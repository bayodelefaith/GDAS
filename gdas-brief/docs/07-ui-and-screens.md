# 07. UI and screens

## 1. UI rules

- Mobile-first responsive: phones (360 px+), tablets (POS primary device), desktops. Bottom tab bar on phones
  (max 5 items + "More"), left sidebar on ≥ 1024 px.
- Touch targets ≥ 44 px. Inputs for quantities/money use numeric keyboards (`inputmode="decimal"`).
- Light and dark themes (system default). High contrast; status never by colour alone (icon + label).
- Money formatting `₦1,234,567.89`; kg `12.500 kg`; dates `19 Nov 2026`; times 24 h `18:00`.
- Sentence case everywhere. Plain English microcopy. Empty states explain what to do next.
- Every destructive or financial action has a confirmation dialog summarising the effect
  (e.g. "Send PO-2026-000014 to Agro Supplies Ltd by email and SMS?").
- Forms validate inline with the shared Zod schemas; server errors map to fields.
- Lists: search, filters, sort, pagination, export (if the role may export). Remember last filters per user (local state only, no browser storage needed beyond session).
- Fields a role cannot see are not rendered at all (the API omits them; the UI must not show empty columns for them).
- Loading skeletons; optimistic updates only for harmless actions (marking notifications read).
- Print styles: receipts 58 mm and 80 mm (`@page` size), A4 for POs, invoices, statements, prescriptions.
- Accessibility: labels on all inputs, focus states, keyboard navigation on desktop (POS: Enter to add, F2 search, F9 pay).

## 2. Navigation per role

| Role | Primary navigation |
|---|---|
| ADMIN | Dashboard · Approvals · Sales · Inventory · Advisory · Purchasing · Supply · Farms · Finance · Payroll · Customers · Reports · Settings (users, roles, settings, tax rules, templates, messages, audit log, jobs, imports) |
| OPS_MANAGER | Dashboard · Approvals · Sales · Inventory · Advisory · Purchasing · Supply · Farms · Finance (partial) · Payroll · Customers · Reports |
| STORE_ATTENDANT | Home (store dashboard) · POS · Advisory · Customers · Stock (own store) · More (shift, returns, transfers, receive goods, counts, expense report) |
| SUPPLY_OFFICER | Home · Orders · Sourcing · Trips · Waste · More (sources, buyers, expense report, reports) |
| FARM_MANAGER | Home · Tasks · Crop cycles · Treatments · Harvest · More (plots, nursery, soil, equipment, requisitions, farm sales, expense reports, attendance, stock, reports) |

Header: location switcher (if user has >1 location), notification bell with count, user menu (profile, change password,
2FA, PIN, logout). Global search for ADMIN/OPS (products, customers, documents by number).

## 3. Key screens

### 3.1 POS (STORE_ATTENDANT, OPS, ADMIN)
Layout (tablet landscape): left = product search and results / favourites grid; right = cart.
- Top bar: store name, shift status (open/closed, opened at), held carts count, customer chip.
- Search: type or scan; results show name, pack, selling price, stock at this store (qty only). Enter adds default pack.
- Favourites grid: Admin-configured per store (top 12–24 items).
- Produce: tapping a produce item opens a weight keypad (kg, 3 dp) with price per kg and computed line total.
- Cart line: name, pack selector, qty stepper, unit price (read-only), line discount (if allowed), line total, remove.
- Bill discount button. If over limit → banner "Needs approval" with "Enter manager PIN" or "Request approval".
- Customer: search by phone/name or quick-create (name, phone, email, consent checkboxes). Shows credit status and
  available credit (approved customers only).
- "Load prescription" button: pick from today's prescriptions at this store.
- Pay: modal with methods (Cash, Transfer, Card, Credit). Split allowed. Cash shows tendered and change. Credit disabled
  with reason if not approved/paused/over limit (with "Request exception"). Restricted product present → "Awaiting Admin
  confirmation" blocks completion.
- After completion: receipt screen with Print (58/80 mm), Email (pre-filled), New sale. Thank-you SMS is automatic.
- Hold cart with a label; resume list.
- Shift: Open shift (float) required before first sale; Close shift (count cash by denomination optional, total required).

### 3.2 Consultation (Advisor)
Stepper, one page per step, all on one route `/advisory/consultations/:id`:
1. Customer (search/create; optional for farm-side use) and subject: Crop / Animal.
2. Details. Crop: crop, stage, variety, farm size + unit, planned harvest date, previous treatments.
   Animal: species, class, number of animals, average weight, age.
3. Symptoms: checklist filtered by subject and host (search box, grouped), free text, photos (camera), severity, spread %.
4. Likely problems: ranked cards with % match, description, photos. Advisor taps "Confirm" (or chooses another problem from search).
5. Options: ranked option cards: product, stock badge (In stock / Partial / Out, with other store qty), dose summary
   ("10 knapsacks per application, 300 ml, 3 rounds → 4 bottles"), cost per treatment (selling price), warnings with
   acknowledgement ticks, substitutes. Advisor selects one or more lines, can edit rounds/packs/instructions.
6. Prescription review: lines, instructions, safety/PPE, follow-up date (default today + intervalDays or +7),
   buttons: Issue · Issue and add to cart · Email · Print. Restricted → "Send for Admin confirmation".

### 3.3 Purchase order send (OPS ≤ ₦200,000, ADMIN)
PO detail page shows status timeline, lines, totals, revision history, split flag. Approved PO shows a primary "Send" button.
Send screen: PDF preview (embedded), email recipients (vendor emails pre-filled, editable), subject and body (template,
editable), SMS recipients and text (editable, character count). Confirm dialog. After send: status SENT, message log rows
with statuses, Resend button.

### 3.4 Goods receiving (attendant, farm manager, OPS, ADMIN)
Open PO (or "receive without PO" for ADMIN/OPS). Per line: ordered packs, received packs, batch no, expiry, condition,
photo. Attendants never see prices. Post → stock updated; GRN number shown. ADMIN/OPS see "Confirm cost" task if invoice
price differs.

### 3.5 Supply order (supply officer; ADMIN/OPS see money panels)
Header: buyer or own store, required date, status timeline. Lines: vegetable, requested kg, sourced, dispatched, delivered,
accepted, rejected. Tabs: Sourcing (add collection: source, kg collected, kg weighed, grade, pickup waste, photo),
Trip (assign to trip), Waste, Delivery (acceptance form with receiver name and signature pad), Money (ADMIN/OPS only:
purchase prices, trip cost allocation, supply prices, totals, profit, invoice).

### 3.6 Farm: crop cycle page (farm manager; ADMIN/OPS see money)
Header: plot, crop, variety, stage, days since start, expected harvest. Timeline of nursery, transplanting, treatments,
harvests, tasks. Buttons: Add treatment (product from farm stock, dose, knapsacks, problem, severity; "Get advice" opens
Advisory in farm mode), Add harvest (then allocate: store / supply / direct sale / waste), Add task. Panels: yield,
input quantities used, pest incidence. ADMIN/OPS panel: costs to date, production cost per kg, income, profit.

### 3.7 Expense report (all roles)
Simple form: date, unit (pre-set by scope), category, description, link to crop cycle/plot (farm), receipt photo(s).
No amount field for FARM_MANAGER, SUPPLY_OFFICER, STORE_ATTENDANT. ADMIN/OPS can enter amount directly.
List shows status chips: Submitted / Queried / Confirmed / Approved / Rejected.

### 3.8 Payroll run (OPS prepares, ADMIN approves)
Run header: frequency, period, pay date, status, totals (gross, deductions, net, employer costs). Grid: one row per employee
with all columns from the old sheet (basic/allowances, overtime, tax, salary due, comment, amount paid, balance retained,
advance recovery, advance balance). Edited cells flagged; rows where the OPS_MANAGER's own line changed are highlighted
for ADMIN. Actions: Recalculate, Add adjustment, Submit for approval (OPS), Approve / Reject (ADMIN), Export bank schedule,
Record payments, Generate payslips, Send payslips (after approval), Lock.

### 3.9 Approvals inbox (ADMIN, OPS)
Tabs by type with counts. Each item: summary, amount, requester, age, link to document, Approve / Reject with note.
OPS sees only types and amounts within its limits.

### 3.10 Settings (ADMIN)
Sections: Company profile (name, RC number, addresses, logo, phone, email for documents), Users, Locations and units,
Approval limits and thresholds, Sales settings, Inventory settings, Advisory settings, Notification settings
(schedules, quiet hours, recipients), Templates, Tax rule sets, Number sequences, Message log, Audit log, Jobs, Imports.

## 4. Documents (PDF and print) content

| Document | Must contain | Never contains |
|---|---|---|
| Receipt | company header, store, receipt no, date/time, cashier first name, customer (if any), lines (name, qty, unit price, discount, total), bill discount, total, payments, change, credit amount and new balance (credit sales), "Thank you" footer, returns policy line | cost, profit |
| Prescription | header, RX no, customer, advisor, date, crop/animal details, diagnosis, products with dose, method, rounds, interval, PHI/withdrawal dates, PPE and safety, follow-up date, disclaimer to follow label instructions | cost |
| Purchase order | header, PO no + revision, date, vendor, deliver to, lines (product, pack, qty, unit price, total), total, expected date, payment terms, notes, authorised by (approver name) | |
| GRN | header, GRN no, PO ref, vendor, location, lines with qty, batch, expiry, condition | prices (staff copy); ADMIN/OPS copy may include cost |
| Customer invoice | header, invoice no, dates, customer, lines, totals, amount paid, balance, bank details for payment | cost |
| Customer statement | opening balance, invoices, payments, closing balance, aging | |
| Delivery note (supply) | order no, buyer, lines in kg, delivered/accepted/rejected, receiver name, signature | prices |
| Requisition / issue slip | number, from/to, lines with qty, batch, withdrawal note (piggery drugs) | prices |
| Payslip | employee, staff code, designation, period, earnings, each deduction, advance recovery and balance, net pay, brought forward, amount paid, YTD gross/tax/pension, employer name | other employees |
| Weekly summary | as `modules/notifications-jobs.md` §5 | |
