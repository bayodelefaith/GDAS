# Screen behaviour

What the main screens show and do. For how they look, use the Leaf templates in `templates/` (repository root) and the
tokens in `apps/web/src/styles/gdas-leaf.css`. Routes below are the app's; figures in the templates are sample data.

## Product rules for every screen

- Money a role can't see is removed by the API and shown as a lock note ("… aren't sent to your role"), never a blank.
- Anything that sends money or documents out (PO, supply invoice, payslips, reminders) has a Send button that stays
  disabled until approved and says why; on press it shows "Sending…" then "Sent HH:MM". A person always presses it.
- Money actions (Send, write-off, void, payment) ask for confirmation first.
- Status is always symbol + word + colour, never colour alone: ✓ OK, ▲ Low, ● Out soon, DEMO.
- One main ("do this next") action per area.
- Workflows show their steps; the current step is marked (`aria-current="step"`).
- A number against a target is shown as a bar with the value and target also written as text.
- Contrast at least 4.5:1; a visible focus ring on every control; touch targets at least 44px (48+ on tablet screens).
- Naira as ₦1,234,567.89; dates as 25 Nov 2026; times in WAT.
- Works at 375, 768, 1024 and 1440px; wide tables scroll inside their box or become cards on phones.
- Motion respects `prefers-reduced-motion`. Icons are Lucide; no emoji as icons.

## 1. Dashboard · `/`

- Every role has its own dashboard (D25). Admin sees everything; the Operations Manager sees money within D19/D20;
  the store attendant sees their store and till; farm manager and supply officer see quantities only (D12, D13).
- Sales today (total, change against the same day last week, count, average basket); margin month to date against the
  target from settings; stock value at cost (both replaced by a lock note for roles that can't see them); 14-day daily
  sales by store, with "View as table"; "Needs you" (PO over the limit, payroll ready, unclosed day); stock alerts; credit
  owed (for the till: cash in drawer and takings by method); farm progress.
- Location select scoped to what the role can see.

## 2. Store home · `/counter`

- Tablet. Actions: New sale (main), Advise a farmer, Take credit payment, Receive stock, Transfer stock, Close the day
  (flagged when a previous day is still open). "My till today": sales count, takings, cash in drawer.

## 3. Point of sale · `/sales`

- Scan or search field with a camera scan button. Product tiles show price and stock; low stock shows ▲; out of stock
  offers "Request transfer".
- A banner when items come from an advisory slip. Basket: quantity buttons, total, payment method (Cash, Bank transfer,
  POS card, On credit; credit needs an approved customer within limit, D09), cash received, change.
- Complete sale is the main action. The attendant never receives cost or margin.

## 4. Stock on hand · `/inventory`

- Status tiles (All, ✓ OK, ▲ Low, ● Out soon) act as filter toggles (`aria-pressed`).
- Filters: search (name, SKU, barcode), location, category. Bulk actions: Draft purchase order, Request transfer, Set
  reorder level.
- Columns: select, item, SKU, status, on hand, reorder at, other store, avg. cost (omitted by the API for store staff),
  price, Ledger link.
- "Stock is calculated from movements, never typed in." The ledger shows every movement; mistakes are reversals, never edits.

## 5. Purchase order · `/purchasing/orders/:id`

- Steps: Drafted, Approve, Send to vendor, Receive goods, Match invoice.
- A warning when the order is over the approval limit (D21; the limit and its effective date come from settings).
- Items: quantity, unit cost (4 dp), last price paid (a rise is flagged ▲), line total; subtotal, delivery, total.
- Decision: a note (required to reject), Approve, Reject. Send: email and SMS only (no WhatsApp), disabled until approved.
  Audit trail.

## 6. Payroll run · `/payroll/runs/:id`

- Admin and Operations Manager only (Admin gives final approval, D22). Steps: Hours and changes in, Calculated, Review and
  approve, Send payslips.
- Totals: staff paid, gross, PAYE and pension (bands from settings), net to pay.
- "Checks to clear": overtime spikes, rate changes, missing bank details; each links to the employee.
- Staff table with gross, PAYE, pension, net and check. Payslips are password-protected PDFs; Send is disabled until approved.

## 7. Advisory consultation · `/advisory/consultations/new`

- A DEMO badge whenever `isDemo` knowledge-base rows are shown.
- The problem: customer, for (crop, poultry, pigs, cattle), crop, stage, problem, area, notes, then Find options.
- Options: product, active ingredient, price, stock at this store; rate, quantity for the area, PHI or withdrawal period,
  hazard class, all from approved knowledge-base rows, otherwise placeholders. A safety note when the notes conflict
  with the PHI. Add to sale, Print advice slip. An out-of-stock option offers Request transfer; non-chemical practice
  notes can be added to the slip. Restricted products need Admin confirmation (D24).

## 8. Supply · `/supply`

- Columns: Awaiting harvest, Packed, In transit, Delivered (to invoice). Cards: order number, produce, farm to buyer,
  quantity, date, ETA, driver.
- Delivered cards show accepted against sent and "Review invoice". Invoices are only sent by a person.
- Farms and piggery summaries link to their own pages.
