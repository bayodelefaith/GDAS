# UI audit against the approved design

> **Written for the previous design.** This audit checked the Neubrutalism screens (25 Nov 2026). The app moved to the
> Leaf templates on 30 Nov 2026, so its findings about corners, borders, shadows and fonts no longer apply. Its open
> behaviour items are carried into `docs/14-ui-improvements.md` Part C.

Audited 25 Nov 2026 against `design-system/gdas-operations-platform/MASTER.md`, `docs/design/ui-handoff.md`, the reference layouts in
`docs/design/canvas-source/` and `docs/design/screens/`, and the "UI design" section and non-negotiable rules in `CLAUDE.md`.
**No code was changed.** Paths below are relative to `apps/web/src/`.

**How it was done.** Code read for every screen, plus Playwright run against the live local app (web on 5173, API on 3000) as the
managing director (Admin), manager (Operations Manager) and cashier (store attendant) demo accounts. Screenshots are in
[`audit/`](audit/) (`NN-screen-role-width.png`; `ref-NB-*-1440.png` are the reference designs; `measurements.json` has the raw numbers).
Contrast was calculated, not eyeballed.

**Limits.**
- There is no `design-system/gdas-operations-platform/pages/` folder, so nothing overrides MASTER.md.
- The demo data has no payroll run, so the payroll run screen was first judged from code only (`06-payroll-manager-1440.png` is the runs list); after its fix it was captured with a run's figures supplied in the browser.
- The demo data has no supply orders, so `/supply` was captured in its empty state.
- The "managing director" is the Admin account and the "store manager" is the Operations Manager account. There is no separate store-manager role.
- Signing in to take the screenshots added login-history rows to the local database.

## Summary

| # | Screen | Route in the app | Status | Gaps (❌ + ⚠️) |
|---|---|---|---|---|
| 1 | Dashboard | `/` → `features/dashboard/DashboardPage.tsx` | Done (one ⚠️: no expected yield, so no harvest-done bar) | 1 (0 ❌, 1 ⚠️) |
| 2 | Cashier home | `/counter` → `features/counter/CounterPage.tsx` | Done (one ⚠️: sign-in still lands on the dashboard) | 1 (0 ❌, 1 ⚠️) |
| 3 | New sale | `/sales` → `features/sales/PosPage.tsx` | Done (2 ⚠️: one deliberate, one the sale number) | 2 (0 ❌, 2 ⚠️) |
| 4 | Stock on hand | `/inventory` → `features/inventory/StockPages.tsx` | Done (one ⚠️: pagination wording) | 1 (0 ❌, 1 ⚠️) |
| 5 | Purchase order approval | `/purchasing/orders/:id` → `features/purchasing/OrderPages.tsx` (`OrderDetailPage`) and `SendOrderPage.tsx` | Done (2 ⚠️: unit cost shows 2 places, no separate delivery line) | 2 (0 ❌, 2 ⚠️) |
| 6 | Payroll run | `/payroll/runs/:id` → `features/payroll/RunPages.tsx` (`RunDetailPage`) | Done (2 ⚠️: no Export register, a check does not open the employee) | 2 (0 ❌, 2 ⚠️) |
| 7 | Advisory consultation | `/advisory/consultations/new` and `/:id?step=1..5` → `features/advisory/ConsultationPages.tsx`, `PrescribeSteps.tsx` | Partial | 6 (2 ❌, 4 ⚠️) |
| 8 | Supply & farms | `/supply` (+ `/farms`) → `features/supply/OrderPages.tsx` | Partial | 4 (3 ❌, 1 ⚠️) |
| 9 | Design system board | none (visual reference only) | n/a | 0 |
| – | Shared parts (theme, fonts, components, shell) | | Partial | 5 (3 ❌, 2 ⚠️) |

"Done" means every requirement in that section of `ui-handoff.md` is met, apart from the one noted gap. The dashboard, the cashier home, the point of sale, stock on hand, the purchase order and the payroll run were finished in their own passes on 25 Nov 2026.

## P0: product-rule and accessibility failures

**Status after the P0 pass (25 Nov 2026): all seven items and the design-system rules below are fixed.** Re-measured on the live app
(`audit/measurements.json`): body font Public Sans on every screen, Lexend Mega on every page title, a 3px green focus ring, no rounded
corners except native radio buttons, no blurred shadows, no page scrolling sideways at 375px, and no control under 44px except the
text links listed under "Still open". Two corrections to the first audit are marked **(corrected)**.

| # | Item | Status |
|---|---|---|
| 1 | Money hidden by role checks | **Fixed.** Farm sales, harvest allocations, supply sourcing and the supply money panel now follow the fields the API sent (`sentAny` in `lib/utils.ts`) and show `LockedField` where they are absent. **(corrected)** `features/inventory/shared.tsx:210` hides a navigation tab, which the design asks for ("hide items the role can't open"), so it is not a failure. The stock page itself still has no lock note: see screen 4. |
| 2 | Send pattern | **Fixed** with one `SendButton` (`components/ui/send-button.tsx`): disabled with the reason in the label, "Sending…", then "Sent HH:MM" in Lagos time. Used on the purchase order, the send screen, payslips (also shown disabled before approval), the supply invoice and payment reminders. |
| 3 | Advisory safety display | **Fixed for option cards.** They show days before harvest, keep-out hours, days between sprays, most sprays per season (crops) or the earliest sale of meat, milk and eggs (animals), protective equipment and the source, and say "Not set in the knowledge base" for anything missing. **(corrected)** Prescriptions already state the PHI in their dose text when it is set (`apps/api/src/advisory/prescription-text.ts:86`); what they lack is a placeholder for a missing value, which is API text and is still open. The **hazard class is not in the data model at all** (no such field in `schema.prisma`), so it cannot be shown: this needs a decision from GDAS. |
| 4 | DEMO badge | **Fixed.** Black on yellow. The wording stays "DEMO: not for use" so the meaning is unmistakable. |
| 5 | Contrast | **Fixed.** `Badge` now uses `NbBadge`: white or yellow with black text, white on red 6.5:1. The tinted pairs below 4.5:1 are gone. |
| 6 | Focus ring | **Fixed.** One global 3px green outline with a 3px offset (`index.css`), measured on the dashboard. |
| 7 | Touch targets | **Fixed.** `Button` is 48px (44px small), `Input` and `Select` 48px, an `xl` 60px size exists, the bell, tab links and checkbox labels are 44px. The point of sale still uses 48px for Pay and Hold; the 60px tablet size is applied in the point-of-sale pass. |
| – | Square corners, Public Sans, no blur | **Fixed.** Radius tokens are 0, 9 `rounded-full` pills are square, the six blurred shadows are gone, the body font is Public Sans. |

**Still open from this list:** text links inside dashboard tiles were 20px (fixed after the last measurement and checked in the next
screen's re-run); the hazard class needs a data-model decision; prescription text has no "not set" placeholder.

The original findings are kept below for reference.

These come first because they break a rule in `CLAUDE.md`, MASTER.md's pre-delivery checklist, or the audit brief.

### Product rules

1. **Money is hidden by role checks in the UI, with no `LockedField`.**
   The API also removes these fields, so nothing leaks, but the design rule is "the UI shows whatever the API sent, and a lock note where it is absent".
   - `features/farms/SalesPages.tsx:205-229`: price, total and net columns behind `manager &&`.
   - `features/farms/HarvestPages.tsx:234-266`: cost per kg and worth columns.
   - `features/supply/OrderPanels.tsx:180-225`: price and cost columns.
   - `features/supply/OrderPages.tsx:335`: `MoneyPanel` behind `manager &&`.
   - `features/inventory/shared.tsx:210-218`: money tabs hidden by role.
   - Done correctly, for reference: `features/inventory/StockPages.tsx:47` (cost columns show only when the API sent `avgCost`), `features/purchasing/OrderPages.tsx:674` (`showPrices = o.total !== undefined`).
   - **Fix:** key every money column on the field being present, and render `LockedField` where it is absent.

2. **No "Send" follows the Send pattern.** The rule is: disabled until approved, with the reason in the label, then "Sending…", then "Sent HH:MM".
   - PO: "Send to the vendor" is a link that appears only when approved (`features/purchasing/OrderPages.tsx:811-815`). It is hidden rather than disabled with a reason.
   - PO send screen: the button never changes to "Sending…" or "Sent" (`features/purchasing/SendOrderPage.tsx:234-236`). It confirms, then navigates away.
   - Payslips: the panel is mounted only after approval (`features/payroll/RunPages.tsx:414`). Send is disabled only when none are made (`:803`). There is no "Sending…" or "Sent HH:MM".
   - Supply invoice: "Sending…" exists (`features/supply/OrderPanels.tsx:633`) but there is no "Sent HH:MM". The button is not gated on approval.
   - Reminders: approving the batch is the send (`features/customers/RemindersPage.tsx:123`). No "Sending…" or "Sent HH:MM".
   - A search for "Sent HH:MM" style output finds none anywhere in the app.
   - **Fix:** one shared `SendButton` used by all four.

3. **Advisory options do not show PHI, withdrawal period or hazard class, and have no placeholder when a value is missing.**
   `features/advisory/PrescribeSteps.tsx:147-264` renders the dose, stock, price and the server's warning list only. The PHI and withdrawal fields exist in the types (`features/advisory/shared.tsx:101-105`) but are never displayed. Rule 8 and the design require approved values or an explicit "not set" placeholder.

4. **The DEMO badge differs from the design.** It is red text, "DEMO: not for use" (`features/advisory/shared.tsx:167`). The design says a black-on-yellow "DEMO". The badge is present wherever `isDemo` is true, so the rule is met; only the look is off.

Checked and fine: no WhatsApp option anywhere (no match in `src/`). Naira is `₦1,234,567.89` through one formatter (`packages/shared/src/money.ts:74`). Dates are `25 Nov 2026` in Africa/Lagos (`packages/shared/src/dates.ts:64`). Amounts and dates are not formatted by hand in the screens.

### Accessibility

5. **Contrast below 4.5:1 on the existing `Badge`** (`components/ui/form.tsx:62-68`, calculated):
   - good (green on tint): **4.09**
   - warn (amber on tint): **4.47**
   - bad (red on tint): **4.25**
   - Fine: info 5.12, muted text 6.5 to 6.8, white on `#15803D` 5.02.
   - **Fix:** use `NbBadge` (`components/ui/nb.tsx:50`) everywhere. Its pairs are all at least 5.0.

6. **The 3px focus ring exists only on the dashboard.** Everywhere else buttons and inputs use `ring-2` with a 2px offset (`components/ui/button.tsx:7`, `components/ui/input.tsx:10`, `components/ui/form.tsx:6`). In the live app, tabbing from the dashboard header lands on a link with a `1px auto` outline. The `:focus-visible` rule is scoped to `.nb-page` (`styles/gdas-neubrutalism.css`), so the shell is outside it.

7. **Touch targets under 44px.**
   - `Button` default is 40px, `sm` is 36px, `icon` is 40px (`components/ui/button.tsx:20-24`). `Input` is 40px (`components/ui/input.tsx:10`).
   - Header icons and profile link are 40px (`app/AppLayout.tsx:60-76`).
   - Measured controls under 43.5px per page: dashboard 7 to 9, point of sale 6 to 10, stock 34 to 45, advisory form 25 to 27, farms 17, purchase order 17.
   - The counter tablet needs 56 to 60px: "Pay (F9)" and "Hold" are `size="lg"`, which is 44px (`features/sales/PosPage.tsx:435,441`), and the quantity buttons are `size="icon"`, which is 40px (`:701,719,731`).

### Design-system rules that fail everywhere except the dashboard

These are not product or accessibility rules, but they decide whether the app looks like the approved design at all.
- **Body font is the system font**, not Public Sans. The measured `font-family` of `body` is `-apple-system`. `font-body` is applied only inside the dashboard.
- **Rounded corners:** 133 `rounded*` classes across 61 files. Measured rounded elements: 0 on the dashboard, 1 to 13 on every other screen.
- **Blurred shadows or blur:** `components/ui/card.tsx:8` (`shadow-sm` and `rounded-xl`), `components/common/common.tsx:177`, `features/sales/PosPage.tsx:586`, `features/inventory/shared.tsx:111`, `features/purchasing/shared.tsx:165` (`shadow-lg`), and `app/AppLayout.tsx:120` (`backdrop-blur`).
- Raw hex colours in components: **none** found in any `.tsx` file.

## Shared parts

- ✅ Theme imported from `styles/gdas-neubrutalism.css` at `index.css:2`. It is applied only through the `nb-*` classes, so older components still use the shadcn defaults (`--radius: 0.625rem`, grey 1px borders).
- ✅ Fonts bundled, not loaded from Google (`main.tsx:2-5`), which matches the production Content-Security-Policy (`font-src 'self'`).
- ✅ Lexend Mega on every page title (`PageHeader`, `components/common/common.tsx`) and card heading (`CardTitle`, `NbTitle`); measured on every screen.
- ✅ Public Sans is the body font everywhere (`--font-sans` in `index.css`); measured on every screen.
- ✅ `Button` `default` (green, white text).
- ✅ `Button` `cta` (yellow, black text) exists (`components/ui/button.tsx`).
- ✅ `Button` `destructive-outline` (white, red text) exists; used for rejecting reminder batches.
- ✅ `Button` `outline` is white with a 3px border and hard shadow; every variant is square with a pressed state and a dashed disabled state.
- ✅ `xl` button size (60px) exists. It is applied on the point-of-sale screen in its own pass.
- ✅ `Card` is the `nb-card` surface: white, 3px black border, 4px hard shadow, square (`components/ui/card.tsx`). `NbCard` is the 5px bento version.
- ✅ `Badge` is symbol + word + colour everywhere (`components/ui/form.tsx` delegates to `NbBadge`).
- ❌ `StepIndicator`: none. Advisory has an inline stepper (`features/advisory/ConsultationPages.tsx:263-288`) that has `aria-current="step"` but a green outline, not the yellow fill.
- ✅ `LockedField` exists (`components/ui/nb.tsx`) and is used on the dashboard, farm sales, harvests and supply orders. The stock page still lacks one.
- ✅ `BulletChart` (`components/charts/BulletChart.tsx`) and `ProgressBar`: bar, 4px target tick, text figures.
- ❌ `DataTable`: none. `Table` (`components/ui/form.tsx`) now has the yellow header, 3px frame and 2px row lines and scrolls inside its box, but there is no TanStack Table, no checkbox column and no bulk bar.
- ✅ `TrendChart` (`components/charts/TrendChart.tsx`) on Recharts 3.11.1: solid green and dashed black 4px lines, end labels, "View as table".
- ✅ Sidebar is 220px with a 3px right border and a yellow active item with a 3px border and hard shadow (`app/AppLayout.tsx`).
- ⚠️ Sidebar items (`app/navigation.ts:38-73`): hides what a role cannot open (matches the design). It adds Approvals, Catalogue, Finance and Settings, splits Supply and Farms, and has no Piggery item.
- ⚠️ Page header: the Lexend title is everywhere; the context line (date · WAT) is only on the dashboard.
- ❌ Counter-tablet layout (header only, no sidebar) does not exist. Below 1024px the app uses a bottom tab bar (`app/AppLayout.tsx:139-153`).
- ✅ Tables scroll inside their own box and the page does not scroll sideways at 375px (measured on stock, point of sale and the dashboard). Screen-reader-only text inside a table is contained by that box, so it cannot widen the page.
- ✅ Reduced motion: buttons, `nb-press` and the nav links stop animating under `prefers-reduced-motion`.

## Screen 1: Dashboard (`/`)

Reference: `ref-NB-Dashboard-1440.png`. Ours: `01-dashboard-md-1440.png`, `01-dashboard-md-768.png`, `01-dashboard-manager-1440.png`, `01-dashboard-cashier-1440/768/375.png`.

- ✅ Bento grid, 4 columns, 20px gap, in the design's order: sales hero, margin and stock value, the 14-day trend beside "Needs your attention", then stock alerts and the rest (`DashboardPage.tsx`).
- ✅ Sales hero: green, span 2, total, change chip with ▲/▼ and words, sales count (`:452-480`).
- ✅ Hero shows the average sale (takings over the number of sales, worked out on the server). ⚠️ The chip says "on the last period", not "vs last Wed", because the period can be a day, a week or a month.
- ✅ "Margin this month" is a bullet chart against `dashboard.marginTargetPct` from settings (default 20%, open item Q30), with the figures written out as text (`BulletChart`, API `sales.marginMtd`). Managers only.
- ✅ "Stock value" at weighted average cost, with a line per location (API `sales.stockValue`, the same figure as the valuation report). Managers only.
- ✅ Profit, margin and stock value are replaced by one `LockedField` for roles without them (seen in `01-dashboard-cashier-1440.png`).
- ✅ "Daily sales · 14 days": a Recharts line chart (solid green, dashed black, 4px, end labels, 15% gridlines, no animation) with a description for screen readers and "View as table" (`TrendChart`, API `salesTrend`, same definition as "Money in"). An attendant gets their own store's line only.
- ✅ "Needs you" tile: yellow, links, symbol + word chips (`:428-449`).
- ✅ "Stock alerts" names the five worst items with ● OUT SOON, ▲ LOW or OUT chips and the quantity, and links to all of them (API `stockAlerts`). "Out soon" is at or below half the reorder level (setting `inventory.outSoonFraction`, open item Q29).
- ✅ Credit owed / cash in drawer for the cashier: receivables card (`:519`) and Tills tile with expected cash.
- ⚠️ Farms progress bar shows how much of the harvest has been shared out (`sharedOutPct`). The design's "62% harvest done" would need an expected yield, which is not recorded anywhere.
- ✅ Location select, top right, for a manager or anyone with several stores; the dashboard asks the server for just that location (`locationId`), which refuses a store the person may not see. A person with one store gets no switch.
- ✅ A dashboard per role (D25): "Admin dashboard", "Operations dashboard", "Store dashboard".
- ✅ Lexend Mega on `h1` and card headings (measured); Public Sans body inside the page.
- ✅ Focus ring is 3px green everywhere (measured on the dashboard).
- ✅ Tile header links are 44px high; no control under 44px on the dashboard (measured).
- ✅ Reduced motion honoured; status shown as symbol + word + colour; naira, dates and "· WAT" correct.

## Screen 2: Cashier home (`/counter`)

Reference: `ref-NB-StoreHome-1440.png`. Ours: `02-counter-cashier-1280.png` (red "Close the day"), `02-counter-cashier-plain-1280.png`, `02-counter-cashier-768.png`, `02-counter-cashier-375.png`.

- ✅ Route and page: `/counter` (`app/router.tsx`, `features/counter/CounterPage.tsx`), for anyone who may sell. A "Counter" link sits in the cashier's navigation, next to the dashboard.
- ✅ Action tiles, each shown only to someone who may use it: New sale (yellow, 2×2 on a wide screen, `/sales`), Advise a farmer (green, advisors only), Take credit payment (`/customers`), Receive stock ("2 deliveries expected today": expected today or late, from the open orders), Transfer stock (names the other store), Close the day.
- ✅ "Close the day" is red, naming the day ("Yesterday (24 Nov) is still open"), when the cashier's till was opened on an earlier Lagos day. It opens the till straight on closing the shift (`/sales?close=1`). With no till open the tile is not shown.
- ✅ "My till today": the person's own sales count, takings (after returns) and the cash that should be in the drawer (API `GET /dashboards/counter`, selling prices only).
- ✅ Header-only tablet layout (`app/CounterLayout.tsx`): green header with the store, the till as a yellow chip ("Till open since 08:02"), the date, the bell, who is signed in, a "Back office" link and sign out. A person with several stores gets a store select.
- ✅ Touch targets: header buttons are 56px, tiles are at least 130px; nothing under 44px measured at 1280, 768 and 375.
- ⚠️ Signing in still lands on the dashboard. Making `/counter` the cashier's landing page is a one-line change and is your decision.

## Screen 3: New sale (`/sales`)

The design suggests `/sales/new`; the app uses `/sales`. Reference: `ref-NB-Sale-1440.png`. Ours: `03-sales-cashier-1280.png`, `03-sales-cashier-768.png`.

- ✅ Counter tablet layout: the till shares the counter's header-only layout (`app/router.tsx`, `app/CounterLayout.tsx`) with a "Back" button to the counter home and the page title "New sale".
- ✅ Scan or search field: 56px, 3px black border with a scan icon, F2 focuses it, and a 56px green camera button beside it (`features/sales/PosPage.tsx`). ⚠️ The handoff text says a 2px green border; the canvas and MASTER.md say 3px black, which is what is built.
- ✅ Product tiles: name, what is left ("40 bag in stock"), and a big 56px button per way to sell it (the price is the button). Low stock reads "▲ Low · 2 bag left" (API `stockLevel`, same rule as the dashboard alerts). The quick picks use the same tile.
- ✅ Nothing left makes a dashed tile: "Out here · 3 at Oda store" (API `otherStores`, quantities only), a "Request transfer" link, and nothing to sell. ⚠️ The link opens the new-transfer form without the product filled in: that form does not take one yet.
- ✅ Advisory slip banner: "Advisory slip ADV-0918 added 2 items for Mr Kehinde Ojo." with "Open slip" (API `prescription` and `itemsFromSlip` on the sale).
- ✅ Basket: "Basket · N items" in Lexend Mega, the customer, lines with 48px − and + buttons, and the total at 28px.
- ✅ "Pay ₦… (F9)" and then "Complete sale" are yellow `cta` buttons at 60px (`size="xl"`); Hold is 60px too. Disabled is dashed with no shadow.
- ⚠️ Payment is a dialog with an amount field for each method (cash, transfer, card, credit), so one sale can be split. The design shows four single-choice buttons and one "cash received" field inline in the basket. The split is a capability the design does not have, so it was kept.
- ⚠️ The sale number (SAL-ODA-08813 in the design header) is not shown while the cart is being built; it is given when the sale completes and appears on the receipt.
- ✅ The cashier gets no cost or margin (the API omits them), and the basket says so for the cashier role.
- ✅ Look: square corners, 3px black borders and hard shadows; 0 rounded elements measured.

## Screen 4: Stock on hand (`/inventory`)

Reference: `ref-NB-Stock-1440.png`. Ours: `04-inventory-cashier-1440.png`, `04-inventory-cashier-768.png`, `04-inventory-cashier-375.png` (the cashier, with two rows ticked).

- ✅ Status tiles All items / ✓ OK / ▲ Low / ● Out or out soon, as filter toggles with `aria-pressed` and a pressed-in look with an inner frame (`features/inventory/StockPages.tsx`). The counts come from the server (`counts`) and do not change with the chosen status. The fourth tile is named "Out or out soon" because it includes items with nothing left; the design's "Out soon" would hide those.
- ✅ The dashboard links here with `?status=ATTENTION` (everything at or below its reorder level, with a "Show all" button); the older `?lowOnly=true` still works.
- ✅ Filters: search (name, SKU, barcode), location, category, and expiring-within.
- ✅ Checkbox column with select-all (partly ticked when some are), 44px hit areas, ticked rows tinted green, and a green bulk bar: "N selected", Draft purchase order (yellow), Request transfer, Set reorder level, Clear. Each button shows only to someone who may do it.
  - Draft purchase order opens the reorder list with just those products ticked, and says how many were not at their reorder level.
  - Request transfer opens the transfer form with those products, asking from the other store into the one on screen.
  - Set reorder level keeps the other places' settings and changes only the ticked ones (the server replaces a product's settings as a whole).
- ✅ Columns: select, item (bold, category beneath), SKU, status, on hand (with the pack breakdown), reorder at, the other store (named in its header; "Other stores" when there are several), average cost and value for those who get them, price, and a Ledger link to the product's movements. Location appears when more than one place is on screen.
- ✅ Caption "Oda store · stock is calculated from movements, never typed in".
- ✅ A role without cost sees a lock note ("Average cost and stock value aren't sent to your role") instead of silent missing columns.
- ✅ Status is a symbol, a word and a colour: ✓ OK, ▲ LOW, ● OUT SOON, ● OUT. An item with a reorder level and nothing left is now listed (it was invisible before), and the server decides the level (the same rule as the dashboard alerts).
- ✅ Header actions "Start stock count" and "Receive goods" for those who may use them.
- ✅ Yellow header row, 2px row lines, numbers right-aligned and tabular; the table scrolls inside its box and the page does not scroll sideways at 375px. No control under 44px.
- ⚠️ "Rows 1–5 of 412" in the design reads "N results" or "Page 1 of 3 · N results" here (shared `Pagination`).

## Screen 5: Purchase order approval (`/purchasing/orders/:id`)

Reference: `ref-NB-Purchasing-1440.png`. Ours: `05-purchase-order-md-1440.png` (Admin, order waiting for approval), `05-purchase-order-md-768.png`, `05-purchase-order-manager-1440.png` (Operations Manager, a draft over the limit).

- ✅ Step indicator Drafted → Approve → Send to vendor → Receive goods → Match invoice (`components/ui/step-indicator.tsx`, used in `features/purchasing/OrderPages.tsx`): done steps are green with a tick, the current step is yellow with `aria-current="step"`, and a screen reader hears "done" and "current step". A cancelled order shows no steps.
- ✅ Over-limit warning states the limit and its date from the setting: "Over the ₦200,000.00 limit for the Operations Manager. It needs an Admin's approval before it can be sent. The limit is a setting (effective from 1 Oct 2026)." Only a manager gets the limit (API `approvalLimit`).
- ✅ Items table: pack, ordered, received, price per pack, **last paid** and total. Last paid comes from the vendor's latest non-cancelled invoice for that product and pack; a price that has risen beyond the tolerance (setting `purchasing.priceVariancePct`) is red with ▲ and "(today's price is higher)" for a screen reader. Subtotal shows only when it differs from the total.
- ✅ Decision card "Your decision": a note box, Approve (green, with the existing confirm dialog) and Reject (red outline). Reject needs a note and calls the approval's reject endpoint, so it works from here as well as from the Approvals page. The label says why it is off: "Reject · not sent for approval" or "Reject · write a note".
- ✅ Sending: "Then send to vendor" shows ✓ Email and ✓ SMS lines (the SMS number masked, `0803 *** 2210`) or "The vendor has no email address or phone number yet." Send stays dashed and disabled with the reason in its label until approved ("Send to the vendor · approve first", "an Admin has to send it" above the limit), then "Sending…" and "Sent HH:MM". Nothing is sent automatically.
- ✅ Audit trail card: who did what and when, in plain words (created the draft, sent it for approval, approved it, rejected it with the note, sent it to the vendor, cancelled it with the reason), oldest first. Only managers get it (API `trail`); internals are never shown.
- ✅ Prices, last paid, the limit, the trail and the contact details come from the API and are absent for others; the page says who can see prices.
- ✅ Look: header chip "Awaiting your approval" for the person who can decide, two-column layout that stacks on a tablet and phone, 0 rounded elements, 0 controls under 44px, no sideways scrolling (measured at 1440 and 768).
- ⚠️ Unit cost shows two decimal places (the price per pack, `Decimal(18,2)`), not the design's four.
- ⚠️ There is no separate delivery line: an order has no delivery cost of its own (delivery is costed on the vendor invoice).

## Screen 6: Payroll run (`/payroll/runs/:id`)

Reference: `ref-NB-Payroll-1440.png`. Ours: `06-payroll-run-md-1440.png` (Admin, run waiting for approval), `06-payroll-run-md-768.png`, `06-payroll-run-manager-1440.png` (Operations Manager, a draft). The demo data has no payroll run, so these were taken with a run's figures supplied in the browser; the real figures come from the API (tested in `payroll.int.test.ts`). `x-denied-payroll-cashier-1440.png` shows "You do not have access to this page".

- ✅ Admin and Operations Manager only (route guard `app/router.tsx`, and the API refuses everyone else).
- ✅ Step indicator Hours & changes in → Calculated → Review & approve → Send payslips (`components/ui/step-indicator.tsx`, `features/payroll/RunPages.tsx`). A draft sits at Calculated, a run waiting for the Admin at Review & approve, an approved or paid run at Send payslips (payslips can go any time after approval), a locked run is all done, a cancelled run shows none.
- ✅ Title "November 2026 payroll" (a weekly run: "Week of 16 Nov 2026 payroll"), "Payroll · restricted" with the run number and dates beneath, and a yellow "Awaiting your approval" chip for the Admin.
- ✅ Four totals: Staff paid (with "2 joined · 1 left"), Gross pay (with "▲ +3.1% vs PAY-M-2026-10"), PAYE · pension (the two added, "Bands effective 1 Jan 2026" from the tax rule set) and Net to pay in green with the pay date. A draft gets its totals too (the server works them out; before, they only appeared after it was sent for approval). Cost to GDAS is a line beneath.
- ✅ "Checks to clear": a yellow region that counts them and names each with the person ("▲ Overtime up 38 h · Musa Kabiru", "● Missing bank details · Tolu Akande"); each chip is a 44px link that scrolls to that person's row and focuses it. The checks are decided on the server (`checks` on each line): missing bank details, overtime up by a set number of hours since the last paid run, net pay moved by a set share, new bank details, no attendance, and the Operations Manager's own pay. The two limits are settings (`payroll.reviewPayChangePct` 10%, `payroll.reviewOvertimeSpikeHours` 20 h; open items Q31, Q32). Shown while the run is a draft or in review.
- ✅ Staff table: name, location, gross, PAYE, pension, other, net, **check** (✓ OK, or each check with a symbol and words), then brought forward, due, paid and balance. Yellow header, thick border, numbers right-aligned, scrolls inside its box.
- ✅ Admin's decision: Approve this run (green), a note and "Send back" (red outline, "· write why" until there is a note), the unsigned tax rules need the box ticked, and "Nothing goes out by itself". The Operations Manager sees "Waiting for the Admin to approve this run." and no decision.
- ✅ "Compared with PAY-M-2026-10": who joined, who is not on this run and whose net pay changed, with the old and new figures.
- ✅ Payslips: before approval a dashed disabled "Send 42 payslips · approve first" with "42 password-protected PDFs, emailed to each staff member… nothing goes out by itself"; after approval the panel makes them and sends only on a press ("Sending…", then "Sent HH:MM").
- ✅ Look: 0 rounded or blurred elements, 0 controls under 44px, no sideways scrolling at 1440, 768 and 375 (measured); every card in the file uses the same thick-border style.
- ⚠️ The design has an "Export register" button. There is no register export in the API yet (the bank schedule CSV is on approved runs), so none was added.
- ⚠️ In the design "Add bank details" is a link that goes to the fix. Here a chip scrolls to the person's row, and the employee record is a separate step in the Employees tab.

## Screen 7: Advisory consultation (`/advisory/consultations/new`)

Reference: `ref-NB-Advisory-1440.png`. Ours: `07-advisory-new-md-1440/768.png`, `07-advisory-new-cashier-1440/768.png`.

- ✅ DEMO badge wherever `isDemo` is true (`PrescribeSteps.tsx:158`, `ConsultationPages.tsx:560`), now black on yellow, still reading "DEMO: not for use".
- ⚠️ The design is one screen (form on the left, options on the right). The app is a five-step flow (details, symptoms, problem, options, prescription), with a step indicator that has `aria-current="step"` (`ConsultationPages.tsx:263-288`). The Find options (yellow) button does not exist as such.
- ⚠️ Form fields: where, crop, growth stage, farm size, animal, class, count, weight, age, notes (`ConsultationForm.tsx:221-428`). There is no For (Crop / Poultry / Pigs / Cattle) segmented control; the problem is chosen in step 3.
- ⚠️ Option cards (`PrescribeSteps.tsx:147-264`): product, stock here and elsewhere, treatment price. Active ingredient appears only for substitutes (`:209-216`).
- ✅ Rate and quantity for the area come from `doseSummary` (`:62,189`).
- ✅ PHI, REI, spray interval, season maximum, earliest sale dates, protective equipment and source are shown with "Not set in the knowledge base" placeholders. The hazard class is not stored in the data model, so it is not shown: needs a GDAS decision.
- ⚠️ Safety callout for note and PHI conflicts: server warnings in an amber box (`:79,218`), not the yellow callout.
- ❌ Add to sale (not found in the advisory screens).
- ✅ Print the advice slip: "Print or download" (`PrescriptionPages.tsx:222`).
- ❌ Out-of-stock option offers Request transfer. Ours lists other locations with no action (`PrescribeSteps.tsx:190-202`).
- ✅ Restricted products need Admin confirmation (`:377`).
- ✅ Advisory content comes from the knowledge base through the API; nothing is invented in the UI.

## Screen 8: Supply & farms (`/supply`, `/farms`)

Reference: `ref-NB-Supply-1440.png`. Ours: `08-supply-md-1440/768.png` (empty state), `08b-farms-md-1440/768.png`.

- ❌ Four columns Awaiting harvest → Packed → In transit → Delivered · to invoice. Ours is a table with a status filter (`features/supply/OrderPages.tsx:37-101`).
- ❌ Cards with order number, produce, farm → buyer, quantity, date, ETA, driver.
- ⚠️ Delivered: sent, delivered, turned-away and accepted kilograms are shown on the order (`features/supply/OrderPanels.tsx:419,444-447`). There is no "Review invoice" yellow action on a card.
- ✅ Invoices are sent only by a person, with "Sending…" then "Sent HH:MM" (`OrderPanels.tsx`).
- ❌ Below the board: Akure farm (harvest progress bar), Ibadan farm (next task, inputs drawn), Piggery (headcount, farrowings, sick pens). Farms is a separate route with its own page, and the piggery record lives under Finance.
- ✅ Money columns follow what the API sent, with a lock note where it did not (`OrderPanels.tsx`, `OrderPages.tsx`).
- ✅ Empty state is clear ("No supply orders").

## Screen 9: Design system board (`NB-System`)

Visual reference for tokens and components. No route is needed, so no gaps are counted. The components it shows are covered under "Shared parts".

## Out of scope

`ui-handoff.md` lists these as "still to design": customers and credit, piggery records, reports, settings, audit log, sign-in. They were not audited.

## Incidental, not UI design

- `features/purchasing/OverviewPage.tsx:70` subtracts two money values with JavaScript `Number` (`Number(total) - Number(CURRENT)`), and `features/purchasing/ReceivingPages.tsx:642` multiplies a unit cost by pack size with `Number`. `CLAUDE.md` rule 3 says money must use `decimal.js`. Both only feed what is displayed.
- `pnpm exec prettier --check apps/web/src` flags `features/supply/supply.test.tsx`. That file was already committed this way.

## Proposed fix order

1. **Shared foundation (lifts every screen at once).**
   - Body font to Public Sans.
   - Global 3px focus ring and a 44px minimum height on `Button` and `Input`, with a 56 to 60px `xl` for the tablet.
   - Add `cta` and `destructive-outline` button variants.
   - Move `Card`, `Badge`, `Table` and `PageHeader` to the `nb-*` look, which also removes the rounded corners and the six blurred shadows.
   - Restyle the sidebar and header (220px, yellow active item, Lexend titles).
   - Fixes P0 items 5, 6 and 7 and most of "design-system rules that fail".
2. **Product rules.**
   - One shared `SendButton`: disabled with its reason, then "Sending…", then "Sent HH:MM". Use it for POs, supply invoices, payslips and reminders.
   - `LockedField` wherever the API omits money.
   - Replace the role checks around money columns with "is the field present".
   - Fixes P0 items 1 and 2.
3. **Advisory safety display.** Show PHI, withdrawal and hazard class on option cards and prescriptions, with "not set" placeholders. Restyle the DEMO badge. Fixes P0 items 3 and 4.
4. **Missing components.** `StepIndicator`, then `DataTable` with a bulk bar and status-tile filters.
5. **Screens, in this order.** Cashier home `/counter` and the tablet layout, point of sale (tiles, 60px Complete sale), stock on hand, purchase order, payroll run, advisory consultation, supply board.
6. **API additions the design needs, then charts.** Add `recharts`, a daily sales series for the 14-day chart, a margin target setting, stock value, average basket and a named stock-alerts list. Then `TrendChart` and `BulletChart`.
