# GDAS UI handoff — screens

> **Styling superseded on 30 Nov 2026** by the Leaf templates in `templates/`. Use this handoff for what each screen
> shows and does, not for how it looks.

Style and tokens: `design-system/gdas-operations-platform/MASTER.md`. Theme: `apps/web/src/styles/gdas-neubrutalism.css`.
Reference markup for each screen: `docs/design/canvas-source/<file>`. Previews: `docs/design/screens/index.html`.
All figures in the designs are sample data. Routes below are suggestions; align them with `docs/06-api.md` and the router.

## Shared shell
- **Desktop/back office:** left sidebar (220px, white, 3px right border). Items: Dashboard, Sales, Inventory,
  Customers & credit, Advisory, Purchasing, Supply & farms, Piggery, Payroll, Reports. Active item = yellow fill,
  3px border, 3px hard shadow, `aria-current="page"`. Hide items the role can't open (Payroll, Finance) — the API still enforces it.
- **Counter tablet:** no sidebar; green header with store, till status (yellow chip), date, notifications, user.
- Page header: breadcrumb or context line (14px bold), title in Lexend Mega 26px uppercase, primary actions right.

## Components to build first (shadcn/ui)
| Component | Notes |
|---|---|
| `Button` | Variants `default` (green, white text), `cta` (yellow, black text), `outline` (white), `destructive-outline` (white, red text). 48px min height; 56–60px `size="xl"` for the tablet. Pressed translate 2px. Disabled: dashed border, no shadow, label explains why ("Send · approve first"). |
| `Card` | `.nb-card`: white, 3px black border, 4px hard shadow, 0 radius. Hero variant: green fill + 5px shadow. |
| `Badge` (status) | `ok` (white, ✓ OK), `low` (yellow, ▲ LOW), `out` (red/white, ● OUT SOON), `demo` (black/yellow). Text always included. |
| `StepIndicator` | `<ol>` grid; done = green + ✓, current = yellow + `aria-current="step"`, upcoming = white. |
| `LockedField` | Dashed card + lock icon + "… aren't sent to your role." Render when the API omits a field. |
| `BulletChart` | Value bar (green) + target tick (black 4px) + text "18.4% · target 20%". |
| `DataTable` | TanStack via shadcn. Yellow uppercase header, 2px row lines, `overflow-x-auto`, checkbox column, bulk bar (green) when rows selected. Numbers right-aligned, tabular. |
| `TrendChart` | Recharts `LineChart`: store A solid green 4px, store B dashed black 4px, labels at line ends, gridlines 15% black, "View as table" link. |

## Screens

### 1. Dashboard — `NB-Dashboard` · `/`
- **Roles:** MD (everything), store manager (own store, no margin/stock value/payroll), cashier (own till).
- **Bento grid, 4 columns, 20px gap:** Sales today (span 2, green hero: total, ▲ vs last week, count, average basket);
  Margin MTD (bullet chart vs target from settings); Stock value at cost — both replaced by one `LockedField` (span 2) for non-MD roles;
  Daily sales 14 days (span 3, `TrendChart`); Needs you (yellow: PO over limit, payroll ready, unclosed day — links);
  Stock alerts (span 2); Credit owed (cashier: cash in drawer + takings by method); Farms progress.
- Location select top right (scoped to what the role can see).

### 2. Cashier home — `NB-StoreHome` · `/counter`
- Tablet. Grid of action tiles: New sale (yellow, 2×2), Advise a farmer (green), Take credit payment, Receive stock,
  Transfer stock, Close the day (red when a previous day is still open). "My till today": sales count, takings, cash in drawer.

### 3. New sale — `NB-Sale` · `/sales/new`
- Scan/search field (56px, 2px green border) + camera scan button. Product tiles (price, stock; low stock shows ▲; out of stock is dashed with "Request transfer").
- Banner when items come from an advisory slip. Basket: ± qty buttons 48px, total, payment method (Cash / Bank transfer / POS card / On credit — credit needs a customer), cash received, change.
- `Complete sale` = yellow 60px. Cashier never receives cost or margin.

### 4. Stock on hand — `NB-Stock` · `/inventory`
- Status tiles (All / ✓ OK / ▲ Low / ● Out soon) act as filter toggles (`aria-pressed`).
- Filters: search (name, SKU, barcode), location, category. Bulk bar: Draft purchase order, Request transfer, Set reorder level.
- Columns: select, item, SKU, status, on hand, reorder at, other store, avg. cost (omitted by API for store staff), price, Ledger link.
- Caption: "stock is calculated from movements, never typed in". Ledger link → movement ledger (reversals, never edits).

### 5. Purchase order approval — `NB-Purchasing` · `/purchasing/orders/:id`
- Steps: Drafted → Approve → Send to vendor → Receive goods → Match invoice.
- Warning note when over the approval limit (limit and effective date come from settings).
- Items table: qty, unit cost (4 dp), last paid (flag rises ▲ in warning colour), line total; subtotal, delivery, total.
- Decision card: note (required to reject), Approve (green) / Reject (red outline). Send section: channels Email / SMS only
  (no WhatsApp), Send disabled until approved; on press show "Sending…" then "Sent HH:MM". Audit trail list.

### 6. Payroll run — `NB-Payroll` · `/payroll/runs/:period`
- MD, finance, payroll only. Steps: Hours & changes in → Calculated → Review & approve → Send payslips.
- Totals: staff paid, gross, PAYE + pension (bands from settings), net to pay (green).
- "Checks to clear" (yellow): overtime spikes, rate changes, missing bank details — each links to the row.
- Staff table with gross, PAYE, pension, net, check. Payslips: password-protected PDFs, Send disabled until approved.

### 7. Advisory consultation — `NB-Advisory` · `/advisory/new`
- "DEMO knowledge base" badge whenever `isDemo` rows are shown. Left: customer, For (Crop/Poultry/Pigs/Cattle), crop, stage, problem, area, notes, Find options (yellow).
- Right: option cards — product, active ingredient, price, stock at this store; rate, quantity for the area, PHI/withdrawal, hazard class
  (all from approved KB rows; placeholders otherwise); safety callout (yellow) when the notes conflict with the PHI; Add to sale, Print advice slip.
  Out-of-stock option offers Request transfer; non-chemical practice notes can be added to the slip.

### 8. Supply & farms — `NB-Supply` · `/supply`
- Four columns: Awaiting harvest → Packed → In transit → Delivered · to invoice. Cards: order no., produce, farm → buyer, quantity, date/ETA/driver.
- Delivered cards show accepted vs sent and "Review invoice" (yellow on the first). Invoices are only sent by a person.
- Below: Akure farm (harvest progress bar), Ibadan farm (next task, inputs drawn), Piggery (headcount, farrowings, sick pens).

### 9. Design system board — `NB-System`
- Visual reference for the tokens and components above.

## Still to design
Customers & credit, piggery records, reports, settings (approval limits, tax bands, templates), audit log, sign-in.
