# 14. UI improvements needed

A code review of the web app (`apps/web/src/`) on 2 Dec 2026. Paths below are relative to `apps/web/src/` unless they start
with `docs/` or `templates/`. This was a reading of the code; the app was **not** run in a browser for this review (see E1).

**The live design is "Leaf".** The app was moved from the Neubrutalism design to the Leaf screen templates in `templates/`
(repository root): Inter, soft rounded surfaces, a forest-green rail and top bar, light and dark themes
(`styles/gdas-leaf.css`, `index.css`). The earlier audit `docs/design/ui-audit.md` (25 Nov) was written against Neubrutalism,
so its findings about rounded corners, hard shadows and fonts no longer apply. Its still-open behaviour items are carried into
Part C.

| Part | What it covers |
|---|---|
| A | Breaks of a rule or the screen spec: fix first |
| B | Flows that stop halfway |
| C | Items still open from the 25 Nov audit |
| D | UI needed for the problems in `docs/13-problems-to-solve.md` |
| E | Quality and maintenance |

---

## Part A: fix first

| # | Problem | Where |
|---|---|---|
| A1 | The design rules in the docs describe the old design | `CLAUDE.md` "UI design", `design-system/gdas-operations-platform/MASTER.md`, `docs/design/ui-audit.md`, `docs/design/ui-handoff.md` |
| A2 | Photos and signatures can't be added in advisory, farms or supply, although the API accepts them | `features/advisory/`, `features/farms/`, `features/supply/` |
| A3 | Money worked out with JavaScript numbers on three screens | `features/purchasing/OverviewPage.tsx:72-73`, `features/purchasing/ReceivingPages.tsx:642`, `features/customers/RemindersPage.tsx:102` |
| A4 | The supply invoice is sent on one tap, with no confirmation | `features/supply/OrderPanels.tsx:645` |
| A5 | The phone and tablet tab bar is not the one the spec gives each role | `app/navigation.ts:82` |
| A6 | Store attendants land on the dashboard, not the counter | `app/router.tsx:187` |
| A7 | On a mobile phone the camera does not open for barcode scanning: the scanner shows a blank screen | `features/sales/BarcodeScanner.tsx`, opened from `features/sales/PosPage.tsx:536-545` |

### A1. The design rules in the docs describe the old design

**Today.**

- `CLAUDE.md` says the UI follows "Neubrutalism harvest", with square corners, 3px black borders and hard shadows, and tells
  every session to read `MASTER.md` and `ui-handoff.md` first.
- The code follows the Leaf templates instead.
- `PROGRESS.md` does not mention the switch.

**Why it matters.** The next person (or Claude Code session) will follow `CLAUDE.md`. They will either "fix" the Leaf screens
back to Neubrutalism, or build new screens in the wrong style.

**Solved when:**

- The "UI design" section of `CLAUDE.md` names Leaf, and points to `templates/` and `templates/assets/css/gdas.css` as the
  reference and to `styles/gdas-leaf.css` for the tokens.
- `MASTER.md` is replaced by a Leaf version, or marked as superseded.
- `docs/design/ui-audit.md` gets a note at the top saying it was written for the previous design.
- The switch is recorded in `PROGRESS.md`, with the date and who approved it.

The product rules that sit in that section still apply under Leaf, so they must be kept:

- money a role can't see is replaced by a lock note;
- Send buttons wait for a person;
- status is always symbol + word + colour;
- contrast is at least 4.5:1;
- touch targets are at least 44px.

### A2. Photos and signatures can't be added in advisory, farms or supply

**Today.** The shared schemas accept photos and files, but no screen in these areas has a file or camera input. Only expenses,
adjustments, vendor invoices, receiving and imports do.

| What the spec asks for | Schema field | Screen that needs the upload |
|---|---|---|
| Symptom photos taken with the camera (`docs/07` §3.2, step 3) | `photoFileIds` in `advisory-schemas.ts` | `features/advisory/ConsultationPages.tsx` |
| Soil test result file | `testResultFileIds` in `farm-schemas.ts` | `features/farms/RecordPages.tsx` |
| Transplanting photos | `photoFileIds` in `farm-schemas.ts` | `features/farms/RecordPages.tsx` |
| Equipment log photos | `photoFileIds` in `farm-schemas.ts` | `features/farms/EquipmentPages.tsx` |
| Sourcing pickup photo (`docs/07` §3.5) | `photoFileIds` in `supply-schemas.ts` | `features/supply/OrderPanels.tsx` |
| Trip receipts | `receiptFileIds` in `supply-schemas.ts` | `features/supply/` trip pages |
| Delivery photos and the receiver's signature (`docs/07` §3.5) | `photoFileIds`, `signatureFileId` | `features/supply/OrderPanels.tsx` (delivery form) |

**Why it matters.**

- Advisors can't attach what the farmer's crop looks like.
- Farm records lose their evidence.
- A delivery has no signed proof, which is what settles a dispute with a buyer.

**Solved when:**

- There is one shared photo picker component: camera on phones (`capture="environment"`), several files, thumbnails, and
  remove before saving. It is built on the upload already used by expenses and receiving.
- That picker is used on every screen in the table.
- A signature pad (draw with a finger, saved as an image) is added on the delivery form.
- Photos show on the record's detail page.

### A3. Money worked out with JavaScript numbers

**Today.**

- `OverviewPage.tsx:73` works out the overdue amount as `Number(total) - Number(CURRENT)`.
- `ReceivingPages.tsx:642` works out a pack cost as `Number(unitCostPerBase) * Number(unitsPerPack)`.
- `RemindersPage.tsx:102` sums balances through `Number`.

`CLAUDE.md` rule 3 says money is never floating point. These values are only displayed, but they can be off by a kobo.

**Solved when** these use the shared decimal helpers from `@gdas/shared`, as the other screens do. Chart heights
(`TrendChart.tsx`, `FinancePages.tsx:30`, `StoreToday.tsx`) can stay as numbers, because they size bars, not amounts.

### A4. The supply invoice is sent on one tap

**Today.** "Send the invoice" (`OrderPanels.tsx:645`) queues the email as soon as it is pressed.

`docs/07` §1 says every financial action has a confirmation that sums up its effect. The purchase order send screen already
does this.

**Solved when** pressing Send opens a confirmation first, such as "Send INV-… for ₦… to <buyer> at <email>?". The same check
should be applied to every Send and write-off in the app (see E3).

### A5. The tab bar is not the one the spec gives each role

**Today.** `primaryTabsFor` takes the first four items of the side navigation (`navigation.ts:82`). The spec (`docs/07` §2)
gives each role its own tabs:

| Role | Tabs today | Tabs in the spec |
|---|---|---|
| Store attendant | Dashboard, Counter, Sales, Inventory | Home, POS, **Advisory**, **Customers**, Stock |
| Farm manager | Dashboard, Inventory, Farms, Reports | Home, **Tasks**, **Crop cycles**, **Treatments**, **Harvest** |
| Supply officer | Dashboard, Inventory, Supply, Customers | Home, **Orders**, **Sourcing**, **Trips**, **Waste** |
| Admin / Ops | Dashboard, Approvals, Sales, Inventory | No list given; these are reasonable |

**Why it matters.** The farm manager and supply officer work mostly on phones. Today their daily screens are two or three taps
deep, while Inventory and Reports take the tab space. Store attendants have no tab for Advisory, which is half their job.

**Solved when** each role has its own tab list, taken from `docs/07` §2, with the rest under More.

### A6. Store attendants land on the dashboard

**Today.** The home route is the dashboard for everyone (`router.tsx:187`). The counter (`/counter`) is a separate page. This
was left as an open choice in the 25 Nov audit.

**Solved when** a store attendant who signs in lands on `/counter`, and the dashboard is still one tap away.

### A7. The camera scanner shows a blank screen on mobile phones

**Reported by GDAS (2 Dec 2026).** On a mobile phone, tapping the camera button on the till opens the "Scan a barcode" sheet,
but the camera picture never appears: the screen stays blank, so goods cannot be scanned.

**How it works today.**

- `BarcodeScanner.tsx` is loaded when the camera button is pressed. It then loads the ZXing library (`@zxing/browser` 0.1.5)
  and calls `decodeFromVideoDevice(undefined, video, …)`, which asks for the back camera
  (`facingMode: 'environment'`).
- It shows the picture in a `<video muted playsInline>` inside the till's bottom-sheet dialog (`PosPage.tsx`, the `Modal` at
  about line 640). That dialog has a blurred backdrop.
- An error message is only shown when the camera call **fails**. If the camera call never finishes, or finishes but gives no
  picture, the sheet stays blank with no message and no way forward except Cancel.
- The camera scanner exists only on the till. Stock counts, receiving and the stock page have no camera scanning, although
  `docs/modules/inventory.md` §7 says counts are entered "on phone (search/scan)".

**Likely causes to check, in this order.** These have not been reproduced; testing on the phone that failed comes first.

1. **The page is not on HTTPS.** Phones only allow the camera on `https://` pages (or `localhost`). A phone opening the app at
   `http://<computer's IP>:5173` cannot use the camera. Note which address the phone was using.
2. **The permission prompt was dismissed or never answered.** The camera call then waits forever, and the code has no
   time limit or "Allow camera" message for that case.
3. **The phone picked the wrong back camera.** On phones with several back cameras (wide, ultra-wide, depth), asking only for
   "the back camera" can pick a lens that gives a black picture. The scanner has no way to switch camera.
4. **The video does not draw inside the dialog.** Some mobile browsers (especially Safari on iPhone) fail to draw a live video
   inside a dialog with a blurred backdrop or a transform. Try the scanner outside the dialog, or without the blur.
5. **The scanner starts before the dialog is open.** React runs the scanner's start-up before the parent `Modal` calls
   `showModal()`, so the camera may be attached while its video element is still hidden.

**Solved when:**

- On Android Chrome and iPhone Safari, over HTTPS, tapping the camera button shows the live back-camera picture within a
  couple of seconds, and a product barcode adds the item to the cart.
- If the camera has not shown a picture after about 5 seconds, the sheet says why and what to do. Examples: "Allow camera
  access for this site in your browser settings", or "The camera needs a secure (https) address".
- The sheet always offers "Type the code instead".
- If the phone has more than one camera, there is a "Switch camera" button (listing devices with
  `BrowserMultiFormatReader.listVideoInputDevices()`), and the last camera used is remembered on that device.
- A torch button is shown where the phone supports it, for scanning in a dark store.
- The Cancel button is 44px tall (it is `h-10`, 40px, today) and styled like the other Leaf buttons.
- The same scanner is available wherever a product is searched on a phone: stock counts (`features/inventory/CountPages.tsx`),
  goods receiving (`features/purchasing/ReceivingPages.tsx`), the stock page, and the "Where else is it?" lookup (D11).
- A manual test on at least one Android phone and one iPhone is recorded in `PROGRESS.md`. Automated tests can't use a real
  camera, so a unit test with a mocked camera covers the "no picture after 5 seconds" message.

---

## Part B: flows that stop halfway

| # | Problem | Where |
|---|---|---|
| B1 | "Request transfer" on the till opens an empty form, and the link is under 44px | `features/sales/PosPage.tsx:781-785` |
| B2 | An out-of-stock advisory option lists other locations with no way to request the stock | `features/advisory/PrescribeSteps.tsx` (the `otherLocations` block) |
| B3 | Farm managers have no attendance screen | `features/payroll/` (Admin/Ops only) |
| B4 | The piggery is split between two menus, and neither is called Piggery | `features/inventory/PiggeryPages.tsx`, `features/finance/PiggeryPage.tsx` |

### B1. "Request transfer" on the till

**Today.**

- When a product is out, the till tile shows "Out here · 3 at Oda" and a "Request transfer" link to `/inventory/transfers/new`.
  The link passes nothing, so the form opens empty.
- The new-transfer form already accepts pre-filled lines through router state (`TransferPages.tsx:174`), which the stock
  page uses.
- The link is `min-h-10` (40px), under the 44px minimum.

**Solved when** the link passes the product, this store as the destination, and the store that has the stock as the source.
The link also needs a 44px tap area.

### B2. An out-of-stock advisory option can't request the stock

**Today.** An option card shows the stock at other locations, but has no action. The 25 Nov audit marked this ❌ against the
design.

**Solved when** the card has a "Request from <place>" action that pre-fills a transfer (as in B1), and a "Refer the customer"
action (see D11).

### B3. Farm managers have no attendance screen

**Today.** `docs/modules/farms.md` §6 says farm managers enter the days, hours and overtime of their weekly-paid workers.
Attendance lives under Payroll, which is Admin and Ops only. (This is item 15 in `docs/13`; the API side is needed first.)

**Solved when** the farm area has an "Attendance" page with a weekly grid: one row per weekly-paid worker of that farm, and
days, hours and overtime as numbers only. It shows Confirmed / Not confirmed status and never shows pay.

### B4. The piggery has no single home

**Today.** Issues of feed and drugs are under Inventory (`/inventory/piggery`). Pig sales, headcount and costs are a tab of
Finance (`/finance/piggery`). Neither menu says "Piggery".

**Solved when** the Admin and Ops reach both from one place: either a Piggery item in the side navigation, or a Piggery page
that links to both. Each person still sees only what their role allows.

---

## Part C: still open from the 25 Nov audit

These are behaviour items, not styling, so they still apply under Leaf. Each needs checking in a browser (E1) before work
starts, because the Leaf port may have changed them.

| # | Item | Where | Needs |
|---|---|---|---|
| C1 | Hazard class is not shown on advisory options or prescriptions | `features/advisory/PrescribeSteps.tsx` | A GDAS decision: hazard class is not in the data model |
| C2 | Prescription text shows nothing when a PHI or withdrawal period is missing; it should say "Not set in the knowledge base" | `apps/api/src/advisory/prescription-text.ts` | API change |
| C3 | No "Export register" on the payroll run | `features/payroll/RunPages.tsx` | API export first |
| C4 | A payroll check (for example "Missing bank details") scrolls to the row but does not open the employee to fix it | `features/payroll/RunPages.tsx` | Link to `/payroll/employees/:id` |
| C5 | The sale number is not shown while the cart is being built | `features/sales/PosPage.tsx` | Decide whether to reserve a number earlier |
| C6 | The farm progress bar shows how much of the harvest is shared out, not harvest progress | `features/dashboard/DashboardPage.tsx`, `features/farms/OverviewPage.tsx` | An expected-yield field on the crop cycle |
| C7 | The consultation is five steps; the design is one screen with options beside the form | `features/advisory/ConsultationPages.tsx` | Check against `templates/advisory.html` (6 steps), which may now be the reference |

---

## Part D: UI needed for `docs/13-problems-to-solve.md`

Each problem in `docs/13` needs screen work as well as API work. The numbers match that document.

| # | Screen change | Where |
|---|---|---|
| D1 (13 #1) | Farm P&L gets an "Inputs used" line, and "Inputs not linked to a crop cycle" beneath it | `features/finance/FinancePages.tsx` (P&L tab), `features/farms/CyclePages.tsx` (money panel) |
| D2 (13 #2) | "Return to store" on an issued requisition. Pick lines, quantities and batches; show issued / returned / net per line | `features/inventory/RequisitionPages.tsx` (detail page), new return form |
| D3 (13 #3) | Automatic stock-loss expenses labelled "Automatic: stock loss" with a link to the adjustment, count or transfer | `features/finance/ExpensePages.tsx` (list and detail) |
| D4 (13 #4) | The write-off confirmation says "₦… will be recorded as bad debt for <unit>" | `features/customers/ReceivablesPages.tsx` (write-off dialog) |
| D5 (13 #5) | Attention item "Farm sales waiting for a price (N, oldest 28 Nov)"; a "Waiting for a price" filter on the sales list | `features/dashboard/DashboardPage.tsx`, `features/farms/SalesPages.tsx` |
| D6 (13 #6) | The pricing form adds amount paid and payment method, shows the balance, and says an invoice will be raised for it; the sale shows its invoice and payment status | `features/farms/SalesPages.tsx` |
| D7 (13 #7) | Recording a sale starts from a harvest, showing "N kg left to share out"; there is a harvested / sent / sold / wasted report | `features/farms/SalesPages.tsx`, `features/farms/HarvestPages.tsx`, `features/reports/ReportsPage.tsx` |
| D8 (13 #11) | "Mark paid" (date and method) on approved expenses; a Paid / Unpaid filter | `features/finance/ExpensePages.tsx` |
| D9 (13 #12) | Closing a shift says the shortage will be recorded as an expense; a cash-variance report per attendant | `features/sales/` (shift close), `features/reports/ReportsPage.tsx` |
| D10 (13 #13) | Any form dated in a closed month shows "November 2026 is closed. Only the Admin can change it, with a reason." with a reason field for the Admin | Shared form component, used by sales, returns, farm sales, supply invoices, stock documents, payroll |
| D11 (13 C1, C3) | "Where else is it?": all stores and farms, plus unallocated harvest, from the till, the stock page and the consultation. "Request from…" and "Refer the customer" actions | `features/sales/PosPage.tsx`, `features/inventory/StockPages.tsx`, `features/advisory/PrescribeSteps.tsx`, new shared lookup panel |
| D12 (13 C2) | Stores request stock from another store or a farm; the source place sees an incoming-requests queue | `features/inventory/TransferPages.tsx` or a new request page; counter tile in `features/counter/CounterPage.tsx` |
| D13 (13 C4) | The requisition form shows how much each source store has of each line, and warns when the request is more than that | `features/inventory/RequisitionPages.tsx:166` (source picker) |
| D14 (13 C5) | Farm dashboard card: "Inputs not used in N days" and "Expiring at the farm", each with "Return to store" | `features/dashboard/DashboardPage.tsx` (farm view), `features/farms/OverviewPage.tsx` |
| D15 (13 C6) | Admin-only "Money flow" page: each unit's outside revenue and costs, the flows between units, and drill-down to documents | New `/finance/flow`, tab in `features/finance/FinancePages.tsx` |
| D16 (13 #16) | "Void" on a pig sale (Admin, with a reason) | `features/finance/PiggeryPage.tsx` |

---

## Part E: quality and maintenance

### E1. Nobody has looked at the Leaf screens in a browser

**Today.** The 25 Nov audit took screenshots of the Neubrutalism screens. The Leaf port came after it. `PROGRESS.md` already
says the Phase 4 (advisory) and Phase 5 (farms, supply) screens were "not seen in a browser", and there are no Playwright tests
for Phase 6 (finance, payroll, piggery).

**Solved when:**

- Each screen has been opened as every role that uses it, at 375, 768 and 1280px wide, in light and dark themes.
- Screenshots are saved in `docs/design/audit/leaf/`.
- The following are checked: money lock notes, no sideways page scroll, tables turning into cards on phones, dialogs as
  bottom sheets, and 44px targets.
- Anything wrong is added to this document.
- Playwright tests are added for one finance, one payroll and one piggery journey.

### E2. Very large screen files

Seven files are over 1,000 lines:

- `features/purchasing/OrderPages.tsx` (1,319)
- `features/catalogue/CataloguePages.tsx` (1,316)
- `features/settings/SettingsPages.tsx` (1,240)
- `features/dashboard/DashboardPage.tsx` (1,148)
- `features/sales/PosPage.tsx` (1,145)
- `features/payroll/RunPages.tsx` (1,100)
- `features/inventory/StockPages.tsx` (1,060)

They are hard to change safely. Split each by page or panel when it is next worked on, not as a project of its own.

### E3. Check every financial action for a confirmation

A4 was found by spot-checking. Every Send, approve, write-off, void, cancel, close-month and payment action should be checked
for a confirmation that names the document, the amount and the effect (`docs/07` §1). Pay particular attention to the supply
money panel (`features/supply/OrderPanels.tsx`), finance (`features/finance/FinancePages.tsx`) and the piggery
(`features/finance/PiggeryPage.tsx`), where none was found.

### E4. Loading states are text, not skeletons

**Today.** Screens show "Loading…" (`components/common/common.tsx:65`). `docs/07` §1 asks for loading skeletons.

**Solved when** lists, tables and dashboard cards show skeletons shaped like what is coming. This is low priority: do it when
E1 shows where waiting is noticeable.

---

## Checked and fine

- Icon-only buttons have screen-reader labels (for example `Remove <product>` and `Less <product>`).
- Inputs are 44px tall with 16px text on phones, so iPhones don't zoom in (`components/ui/input.tsx`).
- Tables turn into labelled cards on phones for every `Table` (`components/ui/form.tsx`).
- Light, dark and system themes can be chosen from the account menu (`lib/theme.tsx`).
- Quantity and money fields use the numeric keyboard (`inputMode`); no `type="number"` fields.
- There are no native `alert` or `confirm` pop-ups.
- No WhatsApp option anywhere.
